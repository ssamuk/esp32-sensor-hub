import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, writeFile, readFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

for (const scenario of ['success', 'failure', 'unexpected-resource', 'public-candidate']) {
  test(`app plan redaction: ${scenario}`, async t => {
    const directory = await mkdtemp(join(tmpdir(), 'app-plan-review-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    await mkdir(join(directory, 'tools'));
    await mkdir(join(directory, 'infra/kubernetes'), { recursive: true });
    await copyFile(resolve('tools/review-app-plan.mjs'), join(directory, 'tools/review-app-plan.mjs'));
    const marker = 'synthetic-private-marker';
    const fake = join(directory, 'terraform');
    await writeFile(fake, `#!${process.execPath}\n` + `
      const fs = require('node:fs');
      if (process.argv[2] === 'plan') {
        if (${JSON.stringify(scenario)} === 'public-candidate' && (!process.argv.includes('-var=expose_public=true') || !process.argv.includes('-var=public_network_controls_verified=true'))) process.exit(1);
        console.error(process.env.TF_VAR_registry_password);
        fs.writeFileSync('plans/app.tfplan', process.env.TF_VAR_registry_password);
        process.exit(${scenario === 'failure' ? 1 : 2});
      }
      console.log(JSON.stringify({variables:{namespace:{value:'sensor-hub-registry-probe'},
        image_digest:{value:'sha256:example'}, registry_host:{value:process.env.TF_VAR_registry_password}},
        planned_values:{outputs:{private_value:{value:process.env.TF_VAR_registry_password}}},
        resource_changes:[{mode:'managed',type:${JSON.stringify(scenario === 'unexpected-resource' ? 'upcloud_network' : 'kubernetes_secret_v1')},
        change:{actions:['create'],after:{data:process.env.TF_VAR_registry_password}}},
        {mode:'managed',type:'kubernetes_service_v1',name:'web',change:{actions:['update'],after:{spec:[{type:${JSON.stringify(scenario === 'public-candidate' ? 'LoadBalancer' : 'ClusterIP')}}]}}}]}));
    `, { mode: 0o700 });
    const result = spawnSync(process.execPath, [join(directory, 'tools/review-app-plan.mjs'), ...(scenario === 'public-candidate' ? ['--public-candidate'] : [])], {
      cwd: directory, encoding: 'utf8', env: { ...process.env, TERRAFORM_BIN: fake, TF_VAR_registry_password: marker },
    });
    assert.equal(result.status, ['success', 'public-candidate'].includes(scenario) ? 0 : 1);
    assert.ok(!`${result.stdout}${result.stderr}`.includes(marker));
    assert.ok(!result.stdout.includes('private_value'));
    assert.ok(!result.stdout.includes('registry_host'));
    if (scenario === 'public-candidate') {
      const summary = JSON.parse(result.stdout.slice(0, result.stdout.lastIndexOf('}') + 1));
      assert.equal(summary.configuration.exposePublic, true);
      assert.equal(summary.configuration.loadBalancerPlan, 'development');
      assert.equal(summary.configuration.estimatedAdditionalMonthlyEurExTax, 12.30);
    }
    assert.ok((await readFile(join(directory, 'infra/kubernetes/plans/plan.log'), 'utf8')).includes(marker));
    if (scenario === 'success') assert.match(result.stdout, /kubernetes_secret_v1/);
    if (process.platform !== 'win32') {
      for (const name of ['app.tfplan', 'plan.log']) {
        assert.equal((await stat(join(directory, 'infra/kubernetes/plans', name))).mode & 0o777, 0o600);
      }
    }
  });
}
