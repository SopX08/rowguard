import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runContractExamples} from '../scripts/api-contract-examples.mjs';

test('documented API examples exercise real HTTP persistence, replay, filtering and errors',{timeout:20000},async()=>{
  const evidence=await runContractExamples();
  assert.ok(evidence.cases.length>=35);
  assert.ok(Object.values(evidence.checks).every(Boolean));
  const spec=JSON.parse(await readFile(new URL('../docs/openapi.json',import.meta.url),'utf8'));
  for(const row of evidence.cases){
    const operation=spec.paths[row.path]?.[row.method];
    assert.ok(operation,'Missing documented operation for '+row.name);
    assert.ok(operation.responses[row.status],'Undocumented status for '+row.name);
  }
  // Full OpenAPI and Draft 2020-12 response validation is a separate Python dev check.
});
