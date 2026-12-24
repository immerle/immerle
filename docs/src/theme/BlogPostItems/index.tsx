import React from 'react';
import {useLocation} from '@docusaurus/router';
import BlogPostItems from '@theme-original/BlogPostItems';
import type BlogPostItemsType from '@theme/BlogPostItems';
import type {WrapperProps} from '@docusaurus/types';

/** The default blog list has no title at all: neither for readers nor for search engines. */
export default function BlogPostItemsWrapper(props: WrapperProps<typeof BlogPostItemsType>): React.ReactElement {
  const isList = useLocation().pathname.replace(/\/$/, '') === '/blog';
  return (
    <>
      {isList && (
        <header className="margin-bottom--xl">
          <h1>What's new in Immerle</h1>
          <p>
            New features and releases, most recent first. Follow along with <a href="/blog/rss.xml">RSS</a>.
          </p>
        </header>
      )}
      <BlogPostItems {...props} />
    </>
  );
}
