// CI pulls its base images from our copies (.github/workflows/mirror-images.yml). These tests fail when
// an image or a tag changes in one place only: CI would go back to Docker Hub, or test another Postgres.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { repoRoot } from './env.mjs'

const read = f => readFileSync(join(repoRoot, f), 'utf8')
const workflow = name => read(`.github/workflows/${name}.yml`)
const copyOf = image => `ghcr.io/effcamp/mirror-${image.split('/').at(-1)}`

const mirrored = [...workflow('mirror-images').split(/^ +image:\n/m)[1].split('    name:')[0].matchAll(/- (\S+)/g)].map(m => m[1])

const bases = new Set()
for (const name of ['api', 'mcp', 'web']) {
  const stages = new Set()
  for (const [, image, stage] of read(`deploy/docker/${name}.Dockerfile`).matchAll(/^FROM (?:--\S+ )?(\S+)(?: AS (\S+))?/gm)) {
    if (!stages.has(image)) bases.add(image)
    stages.add(stage)
  }
}
const postgres = /image: (postgres:\S+)/.exec(read('deploy/docker-compose.yml'))[1]

void test('every image CI needs is mirrored, and nothing else', () => {
  assert.deepEqual(new Set(mirrored), new Set([...bases, postgres]))
})

void test('the release builds on the copies of the Dockerfiles\' base images', () => {
  const contexts = [...workflow('release').matchAll(/^ +(\S+)=docker-image:\/\/(\S+)$/gm)].map(m => [m[1], m[2]])
  assert.deepEqual(new Map(contexts), new Map([...bases].map(image => [image, copyOf(image)])))
})

void test('the checks run the Postgres of the compose file, from its copy', () => {
  assert.equal(/TEST_POSTGRES_IMAGE: (\S+)/.exec(workflow('checks'))[1], copyOf(postgres))
  for (const f of ['src/packages/test-postgres/index.ts', 'scripts/dev.mjs']) assert.match(read(f), new RegExp(`'${postgres}'`))
})

void test('the release starts its images with the Postgres of the compose file, from its copy', () => {
  assert.equal(/POSTGRES_COPY: (\S+)/.exec(workflow('release'))[1], copyOf(postgres))
  assert.match(workflow('release'), new RegExp(`docker tag "\\$POSTGRES_COPY" ${postgres}$`, 'm'))
})

void test('the checks start the gateway on the web image\'s base, from its copy', () => {
  const nginx = [...bases].find(image => image.startsWith('nginx/'))
  assert.equal(/TEST_NGINX_IMAGE: (\S+)/.exec(workflow('checks'))[1], copyOf(nginx))
  assert.match(read('scripts/gateway.test.mjs'), new RegExp(`'${nginx}'`))
})
