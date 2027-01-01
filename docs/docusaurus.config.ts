import {themes as prismThemes} from 'prism-react-renderer';
import type {Config} from '@docusaurus/types';
import type * as Preset from '@docusaurus/preset-classic';

// This runs in Node.js - Don't use client-side code here (browser APIs, JSX...)

/** An entry of the "Sites" menu, which radio and discover have in their header too. */
const site = (name: string, about: string, href: string) => ({
  href,
  target: '_self',
  rel: '',
  html: `<span class="site-name">${name}</span><span class="site-about">${about}</span>`,
});

const config: Config = {
  title: 'Immerle',
  tagline: 'The self-hosted music server with its own apps',
  favicon: 'img/favicon.png',

  future: {
    v4: true, // Improve compatibility with the upcoming Docusaurus v4
  },

  url: 'https://immerle.com',
  baseUrl: '/',
  // The host redirects /docs/x to /docs/x/: links, canonicals and the sitemap must
  // point at the final URL.
  trailingSlash: true,

  organizationName: 'immerle',
  projectName: 'immerle',

  onBrokenLinks: 'throw',

  i18n: {
    defaultLocale: 'en',
    locales: ['en'],
  },

  headTags: [
    {
      tagName: 'link',
      attributes: {rel: 'alternate', type: 'application/rss+xml', title: "What's new in Immerle", href: '/blog/rss.xml'},
    },
  ],

  plugins: ['./plugins/feeds.ts'],

  presets: [
    [
      'redocusaurus',
      {
        // Read the OpenAPI spec straight from the server's generated docs at
        // build time, so the API reference never drifts from the handlers.
        specs: [{spec: '../internal/api/docs/swagger.json', route: '/api/'}],
        theme: {primaryColor: '#1ed760'},
      },
    ],
    [
      'classic',
      {
        docs: {
          sidebarPath: './sidebars.ts',
          routeBasePath: '/docs', // landing lives at the root, docs under /docs
          editUrl: 'https://github.com/immerle/immerle/tree/main/docs/',
          showLastUpdateTime: true, // also dates the page in the sitemap
        },
        blog: {
          blogTitle: "What's new in Immerle",
          blogDescription:
            'New features and releases of Immerle, the open source self-hosted music server: apps, discovery, sonic analysis, imports and more.',
          blogSidebarTitle: 'All posts',
          blogSidebarCount: 'ALL',
          postsPerPage: 10,
          showReadingTime: true,
          showLastUpdateTime: true,
          onInlineAuthors: 'throw',
          onUntruncatedBlogPosts: 'throw',
          // The built-in feed breaks with the patched domutils (see overrides in
          // package.json): plugins/feeds.ts writes /blog/rss.xml instead.
          feedOptions: {type: null},
        },
        pages: {showLastUpdateTime: true},
        sitemap: {
          lastmod: 'date',
          changefreq: null,
          priority: null,
          ignorePatterns: ['/blog/tags/**', '/blog/authors/**', '/blog/archive/**', '/blog/page/**'],
        },
        theme: {
          customCss: './src/css/custom.css',
        },
      } satisfies Preset.Options,
    ],
  ],

  themeConfig: {
    image: 'img/social-card.png',
    colorMode: {
      respectPrefersColorScheme: true,
    },
    navbar: {
      title: 'Immerle',
      logo: {
        alt: 'Immerle Logo',
        src: 'img/logo.svg',
      },
      items: [
        {
          type: 'docSidebar',
          sidebarId: 'tutorialSidebar',
          position: 'left',
          label: 'Docs',
        },
        {to: '/api/', label: 'API', position: 'left'},
        {to: '/blog', label: "What's new", position: 'left'},
        {
          type: 'dropdown',
          label: 'Sites',
          position: 'right',
          items: [
            site('Immerle', 'The self-hosted music server', 'https://immerle.com'),
            site('Radio', 'Live stations from around the world', 'https://radio.immerle.com'),
            site('Discover', 'The music discovery service', 'https://discover.immerle.com'),
          ],
        },
        {
          href: 'https://github.com/immerle/immerle',
          label: 'GitHub',
          position: 'right',
        },
      ],
    },
    footer: {
      style: 'dark',
      // Flat list (no column titles) → a single compact row, not a tall grid.
      links: [
        {label: 'Docs', to: '/docs'},
        {label: 'Installation', to: '/docs/installation'},
        {label: 'FAQ', to: '/docs/faq'},
        {label: 'API', to: '/api/'},
        {label: "What's new", to: '/blog'},
        {label: 'RSS', href: 'https://immerle.com/blog/rss.xml'},
        {label: 'GitHub', href: 'https://github.com/immerle/immerle'},
      ],
      copyright: `© ${new Date().getFullYear()} Immerle · Built with Docusaurus`,
    },
    prism: {
      theme: prismThemes.github,
      darkTheme: prismThemes.dracula,
    },
  } satisfies Preset.ThemeConfig,
};

export default config;
