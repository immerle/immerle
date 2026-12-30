import fs from 'node:fs/promises';
import path from 'node:path';
import type {LoadContext, Plugin} from '@docusaurus/types';
import {compose} from '../src/components/compose';

type Page = {title: string; description: string; url: string; source: string; date?: string};

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Publishes the site for readers other than browsers:
 * - AI assistants: /llms.txt (an index, see llmstxt.org), /llms-full.txt
 *   (everything in one file) and an index.md next to every page;
 * - feed readers: /blog/rss.xml.
 */
export default function feeds({siteConfig, siteDir}: LoadContext): Plugin {
  const abs = (p: string) => new URL(p, siteConfig.url).href;
  // Permalinks come without the trailing slash of the final URL.
  const pageUrl = (permalink: string) => abs(permalink.replace(/\/?$/, '/'));

  return {
    name: 'feeds',
    async postBuild({outDir, plugins}) {
      const content = (name: string): any => plugins.find((p) => p.name === name)?.content;

      const version = content('docusaurus-plugin-content-docs').loadedVersions[0];
      const byId = new Map<string, any>(version.docs.map((d: any) => [d.id, d]));
      const docs: Page[] = [];
      const add = (id: string) => {
        const d = byId.get(id);
        if (d && byId.delete(id)) docs.push({title: d.title, description: d.description, url: pageUrl(d.permalink), source: d.source});
      };
      // Same order as the sidebar.
      const walk = (item: any) => {
        if (item.type === 'doc') add(item.id);
        if (item.link?.type === 'doc') add(item.link.id);
        item.items?.forEach(walk);
      };
      Object.values<any[]>(version.sidebars).flat().forEach(walk);
      [...byId.keys()].forEach(add);

      const posts: Page[] = content('docusaurus-plugin-content-blog').blogPosts.map(({metadata: m}: any) => ({
        title: m.title,
        description: m.description,
        url: pageUrl(m.permalink),
        source: m.source,
        date: new Date(m.date).toISOString().slice(0, 10),
      }));

      const pages = [...docs, ...posts];
      const file = (p: Page) => p.source.replace('@site', siteDir);
      const urls = new Map(pages.map((p) => [file(p), p.url]));

      const markdown = async (p: Page) => {
        const text = (await fs.readFile(file(p), 'utf8'))
          .replace(/^---\n[\s\S]*?\n---\n/, '')
          .replace(/^import .*;\n/gm, '')
          .replace('{/* truncate */}\n', '')
          .replace('<QuickStartCompose />', () => '```yaml title="docker-compose.yml"\n' + compose('change-me') + '```')
          .replace(/<TabItem .*label="([^"]+)">/g, '**$1**')
          .replace(/<\/?(Tabs|TabItem)\b.*>\n?/g, '')
          .replace(/\]\(pathname:\/\/([^)]+)\)/g, (_, to) => `](${abs(to)})`)
          .replace(/\]\((\/[^)]*)\)/g, (_, to) => `](${abs(to)})`)
          .replace(/\]\((\.[^)#]+\.md)(#[^)]*)?\)/g, (_, to, hash = '') => {
            const url = urls.get(path.resolve(path.dirname(file(p)), to));
            if (!url) throw new Error(`feeds: unknown link ${to} in ${p.source}`);
            return `](${url}${hash})`;
          })
          .replace(/^# .*\n/m, '')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
        return `# ${p.title}\n\n${p.date ? `Date: ${p.date}\n` : ''}Source: ${p.url}\n\n${text}\n`;
      };

      const full = await Promise.all(pages.map(markdown));
      await Promise.all(
        pages.map((p, i) => fs.writeFile(path.join(outDir, new URL(p.url).pathname, 'index.md'), full[i])),
      );

      const list = (items: Page[]) =>
        items.map((p) => `- [${p.title}](${p.url}index.md): ${p.date ? `${p.date}. ` : ''}${p.description}`).join('\n');
      const intro = `# Immerle

> Immerle is a free, open source (AGPL-3.0), self-hosted music server. It has its own web, desktop (macOS, Windows, Linux) and Android apps, a terminal client called iml, and it supports the Subsonic / OpenSubsonic API.

It runs as a single Go binary or a Docker image (ghcr.io/immerle/immerle, amd64 and arm64), with SQLite or Postgres. Source code: https://github.com/immerle/immerle
`;
      await fs.writeFile(
        path.join(outDir, 'llms.txt'),
        `${intro}
## Docs

${list(docs)}

## What's new

${list(posts)}

## Optional

- [Everything in one file](${abs('/llms-full.txt')}): all the pages above
- [API reference](${abs('/api/')}): the native REST API
- [Releases](https://github.com/immerle/immerle/releases): downloads and changelogs
`,
      );
      await fs.writeFile(path.join(outDir, 'llms-full.txt'), [intro, ...full].join('\n---\n\n'));

      const items = posts.map(
        (p) => `<item>
<title>${xml(p.title)}</title>
<link>${p.url}</link>
<guid>${p.url}</guid>
<pubDate>${new Date(p.date!).toUTCString()}</pubDate>
<description>${xml(p.description)}</description>
</item>`,
      );
      await fs.writeFile(
        path.join(outDir, 'blog/rss.xml'),
        `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
<title>What's new in Immerle</title>
<link>${abs('/blog/')}</link>
<description>New features and releases of Immerle, the self-hosted music server.</description>
<language>en</language>
<atom:link href="${abs('/blog/rss.xml')}" rel="self" type="application/rss+xml"/>
${items.join('\n')}
</channel>
</rss>
`,
      );
    },
  };
}
