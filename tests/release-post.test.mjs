import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { checkArticle, checkCover, checkFiles, checkPublication, checkPull, checkedRun } from '../scripts/release-post.mjs'

const slug = 'update-4-5-6'
const article = readFileSync(new URL(`../src/content/blog/${slug}.mdx`, import.meta.url), 'utf8')
const release = { tag_name: '4.5.6', published_at: '2026-12-23T14:02:09Z', draft: false, prerelease: false }

test('accepts a published post and only its matching release', () => {
  checkArticle(article, release)
  for (const change of [{ tag_name: '4.5.5' }, { draft: true }, { prerelease: true }, { published_at: null }]) {
    assert.throws(() => checkArticle(article, { ...release, ...change }))
  }
})

test('leaves executable MDX, additional metadata and links for manual review', () => {
  for (const addition of ['<Widget />', '{expression}', 'import X from "module"', 'export const x = 1',
    '[other](https://example.org)', 'www.example.com', 'See (WwW.example.com/news).',
    '![image](local)', '```js', '---', 'text\u202ehidden']) {
    assert.throws(() => checkArticle(article.replace('## Other fixes', addition), release), addition)
  }
  for (const edit of [article.replace('cover:', 'extra: true\ncover:'), article.replace('.webp', '.png'),
    article.replace('7underlines', 'someone'), article.replace('release notes', '<Component/>'),
    article.replace('releases/tag/4.5.6', 'releases/tag/4.5.5')]) {
    assert.throws(() => checkArticle(edit, release))
  }
})

const head = 'a'.repeat(40)
const base = 'b'.repeat(40)
const fork = { full_name: 'werkli/quick-dungeon-crawler-site', id: 1191669729 }
const pr = {
  number: 123, state: 'open', draft: false, commits: 1, changed_files: 2,
  user: { login: 'werkli', id: 267467902 }, mergeable: true, mergeable_state: 'clean',
  requested_reviewers: [], requested_teams: [],
  base: { ref: 'main', sha: base, repo: { full_name: 'Werkstattl/quick-dungeon-crawler-site' } },
  head: { ref: `blog/${slug}`, sha: head, repo: fork },
}

test('requires the tested fork, PR, branch, head and current main at merge time', () => {
  const expected = { number: 123, head, base, publishing: true }
  checkPull(pr, expected, slug)
  for (const change of [{ number: 124 }, { user: { login: 'other' } }, { draft: true }, { state: 'closed' },
    { commits: 2 }, { changed_files: 3 }, { mergeable: null }, { mergeable_state: 'blocked' },
    { requested_reviewers: [{ login: 'reviewer' }] }, { requested_teams: [{ slug: 'reviewers' }] },
    { base: { ...pr.base, ref: 'develop' } }, { base: { ...pr.base, sha: head } },
    { head: { ...pr.head, sha: base } }, { head: { ...pr.head, repo: { ...fork, id: 1 } } },
    { head: { ...pr.head, ref: 'blog/update-4-5-7' } }]) {
    assert.throws(() => checkPull({ ...pr, ...change }, expected, slug))
  }
})

test('publication requires an unchanged, unprotected main and no reviews', () => {
  const verifier = readFileSync(new URL('../scripts/verify-release-post.mjs', import.meta.url), 'utf8')
  assert.ok(verifier.includes("checkPublication(get('branches/main'),"))
  const main = { name: 'main', protected: false, commit: { sha: base } }
  checkPublication(main, [], base)
  for (const change of [{ protected: true }, { protected: undefined }, { name: 'other' }, { commit: { sha: head } }]) {
    assert.throws(() => checkPublication({ ...main, ...change }, [], base))
  }
  assert.throws(() => checkPublication(main, [{ state: 'APPROVED' }], base))
})

test('publisher atomically fast-forwards only main from the verified base to the tested head', () => {
  const workflow = readFileSync(new URL('../.github/workflows/publish-release-post.yml', import.meta.url), 'utf8')
  const publish = workflow.split('\n  deploy:')[0].replace(/\s+/g, ' ')
  assert.ok(publish.includes('pr=$(node scripts/verify-release-post.mjs) gh api graphql -f query='))
  assert.ok(publish.includes('REPO_ID: ${{ github.event.repository.node_id }}'))
  assert.ok(publish.includes('HEAD_SHA: ${{ github.event.workflow_run.head_sha }}'))
  assert.ok(publish.includes('-f repo="$REPO_ID" -f base="$GITHUB_SHA" -f head="$HEAD_SHA"'))
  assert.deepEqual(publish.match(/updateRefs\(input: .*?\}\)/g), [
    'updateRefs(input: {repositoryId: $repo, refUpdates: [ {name: "refs/heads/main", beforeOid: $base, afterOid: $head, force: false} ]})',
  ])
  assert.doesNotMatch(publish, /force: true|\/merge\b/)
  assert.ok(publish.includes('.number == $pr and .merged == true and .base.ref == "main" and .head.sha == $head'))
  assert.ok(publish.includes('.name == "main" and .commit.sha == $head'))
})

test('a successful workflow with a skipped or unrelated job is not a successful check', () => {
  const run = { display_title: 'Release post PR 123', head_sha: head, head_repository: fork,
    event: 'pull_request', path: '.github/workflows/check-release-post.yml', conclusion: 'success',
    actor: pr.user, head_branch: pr.head.ref }
  const job = { name: 'Verify release post', conclusion: 'success', head_sha: head }
  assert.equal(checkedRun(run, [job]), 123)
  for (const change of [{ event: 'push' }, { path: 'other' }, { conclusion: 'failure' },
    { head_repository: null }, { actor: { login: 'other' } }, { display_title: 'Release post PR 1234x' }]) {
    assert.throws(() => checkedRun({ ...run, ...change }, [job]))
  }
  for (const change of [{ name: 'Other' }, { conclusion: 'skipped' }, { head_sha: base }]) {
    assert.throws(() => checkedRun(run, [{ ...job, ...change }]))
  }
})

test('only the two new regular files in a direct child of main are eligible', () => {
  const files = ['mdx', 'webp'].map((ext, i) => ({
    filename: `src/content/blog/${slug}.${ext}`, status: 'added', sha: String(i).repeat(40),
  }))
  const commit = { parents: [{ sha: base }], files }
  const tree = files.map(file => ({ path: file.filename, sha: file.sha, type: 'blob', mode: '100644', size: 1024 }))
  assert.deepEqual(checkFiles(commit, tree, base, slug), files.map(file => file.sha))
  for (const change of [{ parents: [{ sha: head }] }, { parents: [...commit.parents, { sha: head }] },
    { files: [...files, files[0]] }, { files: [files[0], { ...files[1], filename: 'src/pages/index.astro' }] },
    { files: [{ ...files[0], status: 'modified' }, files[1]] }]) {
    assert.throws(() => checkFiles({ ...commit, ...change }, tree, base, slug))
  }
  for (const change of [{ mode: '120000' }, { mode: '100755' }, { size: 10000000 }, { sha: head }]) {
    assert.throws(() => checkFiles(commit, [{ ...tree[0], ...change }, tree[1]], base, slug))
  }
})

test('checks single-frame WebP header, bounds and banner size', () => {
  const banner = readFileSync(new URL(`../src/content/blog/${slug}.webp`, import.meta.url))
  checkCover(banner)
  assert.throws(() => checkCover(banner.subarray(0, -1)))
  for (const offset of [0, 4, 8, 12, 16, 20, 23, 26, 28]) {
    const corrupted = Buffer.from(banner)
    corrupted[offset] ^= 1
    assert.throws(() => checkCover(corrupted))
  }
})
