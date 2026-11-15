import {describe, expect, it} from 'vitest';
import {viewerMayStop, type RunStream, type RunViewer} from '../transcript-core';

const run = (runId: string, initiatorUserId: string, state: RunStream['state'] = 'active'): RunStream => ({runId, agentId: null, initiatorUserId, state});
const viewer = (userId: string, extra: Partial<RunViewer> = {}): RunViewer => ({userId, sessionOwnerId: 'owner', workspaceRole: 'member', ...extra});

describe('viewerMayStop', () => {
  const runs = [run('r-ada', 'ada'), run('r-bo', 'bo')];

  it('offers Stop to whoever started an open run', () => {
    expect(viewerMayStop(viewer('ada'), runs)).toBe(true);
  });

  it('offers Stop to the Session owner and to workspace owners and admins', () => {
    expect(viewerMayStop(viewer('owner'), runs)).toBe(true);
    expect(viewerMayStop(viewer('cy', {workspaceRole: 'admin'}), runs)).toBe(true);
  });

  it('does not offer Stop to a member who started none of the open runs', () => {
    expect(viewerMayStop(viewer('cy'), runs)).toBe(false);
    expect(viewerMayStop(viewer('cy'), [run('r-ada', 'ada')])).toBe(false);
  });

  it('offers Stop when no run is open, as before runs were named', () => {
    expect(viewerMayStop(viewer('cy'), [])).toBe(true);
    expect(viewerMayStop(viewer('cy'), [run('r-ada', 'ada', 'completed')])).toBe(true);
  });
});
