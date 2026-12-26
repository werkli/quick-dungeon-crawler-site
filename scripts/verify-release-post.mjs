// Read-only in both workflows. Only the publisher uses the resulting PR number.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { checkArticle, checkCover, checkedRun, checkFiles, checkPublication, checkPull, game, releaseSlug, site } from './release-post.mjs'

function get(path, repo = site) {
  const data = execFileSync('gh', ['api', '--method', 'GET', `repos/${repo}/${path}`], {
    encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 30000,
  })
  return JSON.parse(data)
}

function blob(sha) {
  const result = get(`git/blobs/${sha}`)
  assert.equal(result.sha, sha)
  assert.equal(result.encoding, 'base64')
  return Buffer.from(result.content, 'base64')
}

function candidate() {
  if (process.env.GITHUB_EVENT_NAME === 'workflow_run') {
    assert.equal(process.env.GITHUB_REPOSITORY, site)
    const { workflow_run: run } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
    assert.ok(Number.isSafeInteger(run.id) && Number.isSafeInteger(run.run_attempt))
    assert.equal(run.workflow_id, get('actions/workflows/check-release-post.yml').id)
    const { jobs } = get(`actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`)
    return { number: checkedRun(run, jobs), head: run.head_sha, base: process.env.GITHUB_SHA,
      branch: run.head_branch, publishing: true }
  }
  const [, , number, head, base] = process.argv
  return { number: Number(number), head, base, publishing: false }
}

const expected = candidate()
const { number, head, base, publishing } = expected
assert.ok(Number.isSafeInteger(number) && number > 0)
assert.match(head, /^[a-f0-9]{40}$/)
assert.match(base, /^[a-f0-9]{40}$/)
const release = get('releases/latest', game)
const slug = releaseSlug(release)
if (publishing) assert.equal(expected.branch, `blog/${slug}`)
checkPull(get(`pulls/${number}`), expected, slug)

// Inspect only immutable Git objects, never evaluate or check out fork code here.
const commit = get(`commits/${head}?per_page=3`)
const tree = get(`git/trees/${head}?recursive=1`)
assert.equal(tree.truncated, false)
const [article, cover] = checkFiles(commit, tree.tree, base, slug)
checkArticle(new TextDecoder('utf-8', { fatal: true }).decode(blob(article)), release)
checkCover(blob(cover))

if (publishing) {
  // Recheck mutable branch and PR state immediately before the atomic fast-forward.
  checkPublication(get('branches/main'), get(`pulls/${number}/reviews?per_page=1`), base)
  checkPull(get(`pulls/${number}`), expected, slug)
}
process.stdout.write(`${number}\n`)
