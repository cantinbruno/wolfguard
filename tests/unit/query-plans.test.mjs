import test from 'node:test';
import assert from 'node:assert/strict';
import {tableScans} from '../../scripts/query-plans.mjs';

test('queries run at each agent contact never read the whole jobs or remote sessions tables',()=>{
  const hot=tableScans().filter(row=>/agent_id=\?/.test(row.sql)&&/scan_jobs|remote_sessions|endpoint_commands/.test(row.sql)&&/LIMIT 1\b|status='running'/.test(row.sql));
  assert.deepEqual(hot.map(row=>row.sql),[]);
});
