import React, {useEffect} from 'react';
import Head from '@docusaurus/Head';
import Layout from '@theme/Layout';
import Link from '@docusaurus/Link';
import useBaseUrl from '@docusaurus/useBaseUrl';
import styles from './index.module.css';

const DOCKER_CMD = `docker run -d --name immerle \\
  -p 4533:4533 \\
  -v ./music:/music:ro \\
  -v immerle-data:/data \\
  ghcr.io/immerle/immerle:latest`;

const FEATURES = [
  {
    glyph: '📱',
    title: 'Its own apps',
    body: 'A web app served by the server itself, installers for macOS, Windows and Linux, an Android APK, and iml for the terminal.',
    to: '/docs/get-started/choosing-a-client',
  },
  {
    glyph: '🎧',
    title: 'Works with Subsonic clients',
    body: 'Full Subsonic / OpenSubsonic: browse, search, stream, playlists, scrobbling. Supersonic, Symfonium and DSub just work.',
    to: '/docs/clients',
  },
  {
    glyph: '🔁',
    title: 'Every device in sync',
    body: 'Pick up on your phone where your laptop left off, or play on one device and control it from another.',
    to: '/docs/clients#multi-device-playback',
  },
  {
    glyph: '🎛️',
    title: 'Sonic analysis',
    body: 'Tempo, key and energy measured on your own server, for track radio, mood playlists, endless queues and Auto-DJ.',
    to: '/docs/features/sonic',
  },
  {
    glyph: '✨',
    title: 'Discovery',
    body: 'Genre, decade and personal playlists, mixes from ListenBrainz, Last.fm and ReccoBeats, and a yearly Wrapped.',
    to: '/docs/features/discovery',
  },
  {
    glyph: '🌍',
    title: 'On-demand catalog',
    body: "Stream tracks you don't own yet from Jamendo, Internet Archive, Free Music Archive or your own HTTP source.",
    to: '/docs/features/on-demand-providers',
  },
  {
    glyph: '📥',
    title: 'Bring your music',
    body: 'Import public Spotify and Deezer playlists, and the albums you bought on Bandcamp.',
    to: '/docs/features/playlist-import',
  },
  {
    glyph: '🔊',
    title: 'Jam sessions',
    body: 'Listen together in sync, share a track with a link, and build playlists with other people.',
    to: '/docs/features/social',
  },
  {
    glyph: '📻',
    title: 'Radio & podcasts',
    body: 'Built-in internet radio stations by country, and podcasts from Apple Podcasts and other directories.',
    to: '/docs/features/radio-podcasts',
  },
];

const DESCRIPTION =
  'Immerle is a free, open source, self-hosted music server with web, desktop and Android apps. Stream your library, discover music and keep your Subsonic clients.';

const STRUCTURED_DATA = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': 'https://immerle.com/#organization',
      name: 'Immerle',
      url: 'https://immerle.com/',
      logo: 'https://immerle.com/img/logo-512.png',
      sameAs: ['https://github.com/immerle/immerle'],
    },
    {
      '@type': 'WebSite',
      name: 'Immerle',
      url: 'https://immerle.com/',
      publisher: {'@id': 'https://immerle.com/#organization'},
    },
    {
      '@type': 'SoftwareApplication',
      name: 'Immerle',
      description: DESCRIPTION,
      url: 'https://immerle.com/',
      applicationCategory: 'MultimediaApplication',
      operatingSystem: 'Linux, Docker, macOS, Windows, Android, Web',
      offers: {'@type': 'Offer', price: '0', priceCurrency: 'USD'},
      license: 'https://www.gnu.org/licenses/agpl-3.0.html',
      downloadUrl: 'https://github.com/immerle/immerle/releases/latest',
      image: 'https://immerle.com/img/social-card.png',
      publisher: {'@id': 'https://immerle.com/#organization'},
    },
  ],
};

export default function Home(): React.ReactElement {
  // Transparent navbar over the hero that turns solid once scrolled.
  // The `home-page` body class scopes the navbar styling to this page only.
  useEffect(() => {
    document.body.classList.add('home-page');
    const onScroll = () =>
      document.body.classList.toggle('nav-scrolled', window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, {passive: true});
    return () => {
      window.removeEventListener('scroll', onScroll);
      document.body.classList.remove('home-page', 'nav-scrolled');
    };
  }, []);

  return (
    <Layout title="Self-hosted music server with its own apps" description={DESCRIPTION}>
      <Head>
        <script type="application/ld+json">{JSON.stringify(STRUCTURED_DATA)}</script>
      </Head>
      <main className={styles.main}>
        <div className={styles.aurora} aria-hidden="true" />
        <div className={styles.grain} aria-hidden="true" />

        <section className={styles.hero}>
          <img
            className={styles.logo}
            src={useBaseUrl('/img/logo.svg')}
            alt="Immerle"
            width={104}
            height={85}
          />
          <p className={styles.kicker}>Self-hosted · up in minutes</p>
          <h1 className={styles.title}>
            Own every
            <br />
            beat of your <span className={styles.sings}>music</span>
          </h1>
          <p className={styles.lede}>
            Immerle is the open source music server for your own library: stream,
            share and discover, with no subscription and no lock-in.
          </p>

          <div className={styles.ctas}>
            <Link className={styles.primary} to="/docs">
              Read the docs
            </Link>
            <Link className={styles.secondary} href="https://github.com/immerle/immerle">
              View on GitHub ↗
            </Link>
          </div>

          <div className={styles.terminal}>
            <div className={styles.termBar} aria-hidden="true">
              <span /><span /><span />
              <em>drop in your music, hit play</em>
            </div>
            <pre className={styles.termBody}>
              <code>{DOCKER_CMD}</code>
            </pre>
          </div>
        </section>

        <section className={styles.screenshot}>
          <img
            src={useBaseUrl('/img/screenshots/home.webp')}
            srcSet={`${useBaseUrl('/img/screenshots/home-720.webp')} 720w, ${useBaseUrl('/img/screenshots/home-1080.webp')} 1080w, ${useBaseUrl('/img/screenshots/home.webp')} 1600w`}
            sizes="(max-width: 1080px) calc(100vw - 3rem), 1032px"
            alt="The Immerle web app: recently played albums and playlists made for the listener"
            width={1600}
            height={807}
            loading="lazy"
          />
        </section>

        <section className={styles.featuresSection}>
          <h2 className={styles.featuresTitle}>What your music server can do</h2>
          <div className={styles.features}>
            {FEATURES.map((f) => (
              <Link key={f.title} to={f.to} className={styles.card}>
                <span className={styles.cardGlyph} aria-hidden="true">{f.glyph}</span>
                <h3 className={styles.cardTitle}>{f.title}</h3>
                <p className={styles.cardBody}>{f.body}</p>
              </Link>
            ))}
          </div>
        </section>

        <section className={styles.outro}>
          <h2 className={styles.outroTitle}>Up and running in a couple of minutes.</h2>
          <Link className={styles.primary} to="/docs/get-started/quick-start">
            Get started →
          </Link>
          <p className={styles.outroLinks}>
            <Link to="/blog">What's new</Link>
            <Link to="/docs/faq">Questions and answers</Link>
          </p>
        </section>
      </main>
    </Layout>
  );
}
