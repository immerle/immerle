import React, {useEffect, useState} from 'react';
import CodeBlock from '@theme/CodeBlock';
import {compose} from './compose';

function randomPassword(): string {
  const bytes = new Uint8Array(18);
  window.crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

// A fresh admin password baked in every time this component mounts, i.e.
// every page load, so nobody ships "change-me" to production.
export default function QuickStartCompose(): React.ReactElement {
  const [password, setPassword] = useState('change-me');
  useEffect(() => setPassword(randomPassword()), []);

  return (
    <CodeBlock language="yaml" title="docker-compose.yml">
      {compose(password)}
    </CodeBlock>
  );
}
