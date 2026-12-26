// Used on both sides of the trust boundary. No npm dependencies or MDX evaluation.
import assert from 'node:assert/strict'

export const game = 'Werkstattl/quick-dungeon-crawler-rpg-od'

export function releaseSlug(release) {
  const version = release.tag_name
  assert.match(version, /^\d+\.\d+\.\d+$/)
  assert.equal(release.draft, false)
  assert.equal(release.prerelease, false)
  assert.ok(release.published_at && Number.isFinite(Date.parse(release.published_at)))
  return `update-${version.replaceAll('.', '-')}`
}

export function checkArticle(text, release) {
  const slug = releaseSlug(release)
  const version = release.tag_name

  // Only the blog template, prose, headings, lists, emphasis and one fixed link.
  // In particular, never accept JSX, JS expressions, ESM, escapes or arbitrary YAML.
  const [start, title, author, summary, date, cover, alt, end, ...body] = text.trimEnd().split('\n')
  assert.ok(start === '---' && end === '---')
  assert.ok(title.startsWith(`title: "Update ${version}: `))
  assert.equal(author, 'author: "7underlines"')
  assert.equal(date, `date: "${release.published_at.slice(0, 10)}"`)
  assert.equal(cover, `cover: "./${slug}.webp"`)
  for (const [field, line] of [['title', title], ['description', summary], ['coverAlt', alt]]) {
    assert.ok(line.startsWith(`${field}: "`) && line.endsWith('"'))
    const value = line.slice(field.length + 3, -1)
    assert.ok(value.trim() && !/["\\<>{}\p{C}\p{Zl}\p{Zp}]/u.test(value), `Unsafe ${field}`)
  }
  assert.equal(body.pop(), `Read the [full release notes on GitHub](https://github.com/${game}/releases/tag/${version}).`)
  assert.ok(body.some(line => /[a-z]/i.test(line)))
  for (const line of body) {
    assert.ok(/^[\p{L}\p{N} .,!?;:'"‘’“”()#+%*$/=–—−→-]*$/u.test(line), 'Unsupported markup')
    assert.ok(!/\b(import|export)\b|^ *---|:\/\/|\bwww\./i.test(line), 'Unsupported syntax')
  }
  return slug
}

export const site = 'Werkstattl/quick-dungeon-crawler-site'
const fork = { full_name: 'werkli/quick-dungeon-crawler-site', id: 1191669729 }
const author = { login: 'werkli', id: 267467902 }

function checkSource(user, repo) {
  assert.ok(user?.login === author.login && user.id === author.id, 'Unexpected author')
  assert.ok(repo?.full_name === fork.full_name && repo.id === fork.id, 'Unexpected fork')
}

// A fork workflow_run can have an empty pull_requests array. Bind the run name
// to the PR number and independently verify the actor, job, head and live PR.
export function checkedRun(run, jobs) {
  assert.equal(run.event, 'pull_request')
  assert.equal(run.path, '.github/workflows/check-release-post.yml')
  assert.equal(run.conclusion, 'success')
  checkSource(run.actor, run.head_repository)
  assert.match(run.head_branch, /^blog\/update-\d+-\d+-\d+$/)
  const match = /^Release post PR ([1-9]\d*)$/.exec(run.display_title)
  assert.ok(match, 'Missing PR number')
  assert.ok(jobs.some(job => job.name === 'Verify release post' &&
    job.head_sha === run.head_sha && job.conclusion === 'success'), 'No successful verification job')
  return Number(match[1])
}

export function checkPull(pr, expected, slug) {
  assert.equal(pr.number, expected.number)
  assert.equal(pr.state, 'open')
  assert.equal(pr.draft, false)
  checkSource(pr.user, pr.head.repo)
  assert.equal(pr.base.repo.full_name, site)
  assert.equal(pr.base.ref, 'main')
  assert.equal(pr.base.sha, expected.base)
  assert.equal(pr.head.ref, `blog/${slug}`)
  assert.equal(pr.head.sha, expected.head)
  assert.equal(pr.commits, 1)
  assert.equal(pr.changed_files, 2)
  if (expected.publishing) {
    assert.equal(pr.mergeable, true)
    assert.equal(pr.mergeable_state, 'clean')
    assert.deepEqual(pr.requested_reviewers, [], 'Review requested')
    assert.deepEqual(pr.requested_teams, [], 'Team review requested')
  }
}

export function checkPublication(main, reviews, base) {
  assert.equal(main.name, 'main')
  assert.equal(main.protected, false, 'Automatic publication requires unprotected main')
  assert.equal(main.commit.sha, base, 'Main has changed')
  assert.deepEqual(reviews, [], 'Manual review in progress')
}

export function checkFiles(commit, tree, base, slug) {
  assert.deepEqual(commit.parents.map(parent => parent.sha), [base], 'Not based directly on current main')
  assert.equal(commit.files.length, 2)
  return [['mdx', 32 * 1024], ['webp', 1024 * 1024]].map(([ext, limit]) => {
    const path = `src/content/blog/${slug}.${ext}`
    const file = commit.files.find(item => item.filename === path)
    const entry = tree.find(item => item.path === path)
    assert.equal(file?.status, 'added', `Expected new ${path}`)
    assert.equal(entry?.type, 'blob')
    assert.equal(entry.mode, '100644')
    assert.ok(entry.size > 0 && entry.size <= limit, `Invalid size for ${path}`)
    assert.match(entry.sha, /^[a-f0-9]{40}$/)
    assert.equal(entry.sha, file.sha)
    return entry.sha
  })
}

// Limit covers to one lossy VP8 key frame without metadata. Astro decodes the
// actual pixels in the read-only build, never in the privileged job.
export function checkCover(bytes) {
  assert.ok(bytes.length > 30 && bytes.toString('latin1', 0, 4) === 'RIFF')
  assert.equal(bytes.readUInt32LE(4) + 8, bytes.length)
  assert.equal(bytes.toString('latin1', 8, 16), 'WEBPVP8 ')
  const size = bytes.readUInt32LE(16)
  assert.equal(20 + size + size % 2, bytes.length)
  assert.equal(bytes[20] & 1, 0)
  assert.equal(bytes.readUIntBE(23, 3), 0x9d012a)
  assert.equal(bytes.readUInt16LE(26), 1200)
  assert.equal(bytes.readUInt16LE(28), 250)
}
