// Reads public GitHub data into data/github.json. Needs GITHUB_TOKEN.
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const here = (p) => new URL(p, import.meta.url);
const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log('No GITHUB_TOKEN set: skipping the fetch. Cards will use existing or sample data.');
  process.exit(0);
}

const { username } = JSON.parse(await readFile(here('config.json'), 'utf8'));

async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'profile-cards' },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
  const body = await res.json();
  if (body.errors) throw new Error(JSON.stringify(body.errors));
  return body.data;
}

const { user } = await gql(
  `query($login:String!){ user(login:$login){
    createdAt
    followers{ totalCount }
    pullRequests{ totalCount }
    issues{ totalCount }
    contributionsCollection{ contributionCalendar{
      totalContributions
      weeks{ contributionDays{ date weekday contributionCount contributionLevel } }
    } }
  } }`,
  { login: username },
);
if (!user) throw new Error(`No GitHub user called ${username}`);

// Commits: contributionsCollection covers at most a year, so add the years up.
let commits = 0;
for (let y = new Date(user.createdAt).getUTCFullYear(); y <= new Date().getUTCFullYear(); y++) {
  const d = await gql(
    `query($login:String!,$from:DateTime!,$to:DateTime!){ user(login:$login){
      contributionsCollection(from:$from,to:$to){ totalCommitContributions } } }`,
    { login: username, from: `${y}-01-01T00:00:00Z`, to: `${y}-12-31T23:59:59Z` },
  );
  commits += d.user.contributionsCollection.totalCommitContributions;
}

// Public, non-fork repos the user owns.
let stars = 0;
let repos = 0;
let after = null;
const languages = {};
do {
  const d = await gql(
    `query($login:String!,$after:String){ user(login:$login){
      repositories(first:100,after:$after,ownerAffiliations:OWNER,privacy:PUBLIC,isFork:false){
        totalCount pageInfo{ hasNextPage endCursor }
        nodes{ stargazerCount languages(first:30){ edges{ size node{ name } } } } } } }`,
    { login: username, after },
  );
  const r = d.user.repositories;
  repos = r.totalCount;
  for (const n of r.nodes) {
    stars += n.stargazerCount;
    for (const e of n.languages.edges) languages[e.node.name] = (languages[e.node.name] ?? 0) + e.size;
  }
  after = r.pageInfo.hasNextPage ? r.pageInfo.endCursor : null;
} while (after);

const LEVEL = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };
const cal = user.contributionsCollection.contributionCalendar;
const data = {
  commits, stars, repos, languages,
  pullRequests: user.pullRequests.totalCount,
  issues: user.issues.totalCount,
  followers: user.followers.totalCount,
  totalContributions: cal.totalContributions,
  weeks: cal.weeks.map((w) => w.contributionDays.map((d) => ({
    date: d.date, weekday: d.weekday, count: d.contributionCount, level: LEVEL[d.contributionLevel],
  }))),
};
await mkdir(here('data/'), { recursive: true });
await writeFile(here('data/github.json'), JSON.stringify(data, null, 1));
console.log(`Fetched ${username}: ${commits} commits, ${repos} repos, ${cal.totalContributions} contributions this year.`);
