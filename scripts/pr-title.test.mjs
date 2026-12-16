import { test } from 'node:test'
import assert from 'node:assert/strict'
import { titleProblem, TYPES } from './pr-title.mjs'
import { parseCommit } from './release-version.mjs'

test('takes Conventional Commits, with or without a scope or a `!`', () => {
  for (const title of [
    'feat(food): swipe between days',
    'fix: keep the day arrows in place',
    'refactor(gym-api)!: drop the old route',
    'chore(deps): bump the npm-minor-patch group across 1 directory with 5 updates',
    'feat: file problem reports as GitHub issues (#271)'
  ]) assert.equal(titleProblem(title), null, title)
})

test('refuses everything else', () => {
  for (const title of ['', 'Swipe between days', 'feat swipe', 'feat:swipe', 'feat: ', 'Feat: swipe', 'feat(): swipe', 'feature: swipe', 'wip: swipe', ' feat: swipe', 'Revert "feat: swipe"']) {
    assert.notEqual(titleProblem(title), null, title)
  }
})

test('the release reads every title this takes', () => {
  for (const type of TYPES) {
    const title = `${type}(x): y`
    assert.equal(titleProblem(title), null)
    assert.equal(parseCommit({ sha: '', subject: title }).type, type)
  }
})
