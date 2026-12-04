import { signIn } from '@goalkeeper/sdk/web';
import { Button, field } from '@goalkeeper/sdk/ui';
import { useState } from 'react';

export function SignIn() {
  const [token, setToken] = useState('');
  return (
    <form
      className="m-auto w-80 space-y-3 p-4"
      onSubmit={e => {
        e.preventDefault();
        if (token.trim()) signIn(token);
      }}
    >
      <h1 className="text-lg">goalkeeper</h1>
      <input className={field} type="password" autoFocus aria-label="Access token" placeholder="Access token" value={token} onChange={e => setToken(e.target.value)} />
      <p className="text-xs text-muted-foreground">The server printed a link with it, or it is the GOALKEEPER_TOKEN you set.</p>
      <Button type="submit" variant="primary">Sign in</Button>
    </form>
  );
}
