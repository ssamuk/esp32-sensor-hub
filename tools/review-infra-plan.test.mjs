import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, writeFile, readFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

for (const [fails, replace] of [[false, false], [true, false], [false, true]]) {
  test(`plan review ${fails ? 'failure hides diagnostics' : 'prints only selected inputs and hides credentials'}${replace ? ' with worker replacement' : ''}`, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'infra-review-test-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    await mkdir(join(directory, 'tools'));
    await mkdir(join(directory, 'infra/terraform'), { recursive: true });
    await copyFile(resolve('tools/review-infra-plan.mjs'), join(directory, 'tools/review-infra-plan.mjs'));
    const marker = 'synthetic-private-value-must-not-appear';
    const fake = join(directory, 'terraform');
    await writeFile(fake, `#!${process.execPath}\n` + `
      const fs = require('node:fs');
      if (process.argv[2] === 'plan') {
        require('node:assert/strict').equal(process.argv.includes('-replace=upcloud_kubernetes_node_group.workers'), ${replace});
        console.error(process.env.UPCLOUD_TOKEN);
        fs.writeFileSync('plans/m5.tfplan', process.env.UPCLOUD_TOKEN);
        process.exit(${fails ? 1 : 2});
      }
      console.log(JSON.stringify({variables:{
        zone:{value:'fi-hel2'},worker_plan:{value:'STARTER-2xCPU-4GB'},
        worker_count:{value:1},kubernetes_version:{value:'1.35'},
        api_allowed_cidrs:{value:process.env.UPCLOUD_TOKEN}},
        planned_values:{outputs:{private_value:{value:process.env.UPCLOUD_TOKEN}}},
        resource_changes:[{mode:'managed',type:'upcloud_network',change:{actions:['create']}},
        {mode:'managed',type:'upcloud_kubernetes_cluster',change:{actions:['update'],
          before:{control_plane_ip_filter:['synthetic-before'],labels:{private:process.env.UPCLOUD_TOKEN}},
          after:{control_plane_ip_filter:[process.env.UPCLOUD_TOKEN],labels:{private:'synthetic-after'}}}}]}));
    `, { mode: 0o700 });
    const result = spawnSync(process.execPath, [join(directory, 'tools/review-infra-plan.mjs'),
      ...(replace ? ['--replace-workers'] : [])], {
      cwd: directory, encoding: 'utf8', env: { ...process.env, TERRAFORM_BIN: fake, UPCLOUD_TOKEN: marker },
    });
    assert.equal(result.status, fails ? 1 : 0);
    assert.ok(!`${result.stdout}${result.stderr}`.includes(marker));
    assert.ok((await readFile(join(directory, 'infra/terraform/plans/plan.log'), 'utf8')).includes(marker));
    if (!fails) {
      assert.match(result.stdout, /STARTER-2xCPU-4GB/);
      assert.ok(!result.stdout.includes('api_allowed_cidrs'));
      assert.ok(!result.stdout.includes('private_value'));
      const summary = JSON.parse(result.stdout.slice(0, result.stdout.lastIndexOf('}') + 1));
      assert.deepEqual(summary.changes[1].changedFields, ['control_plane_ip_filter', 'labels']);
      assert.ok(!result.stdout.includes('synthetic-before'));
      assert.ok(!result.stdout.includes('synthetic-after'));
    }
    if (process.platform !== 'win32') {
      for (const name of ['m5.tfplan', 'plan.log']) {
        assert.equal((await stat(join(directory, 'infra/terraform/plans', name))).mode & 0o777, 0o600);
      }
    }
  });
}
