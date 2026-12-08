import { Problem } from '@goalkeeper/sdk/ui';
import { useApi } from '@goalkeeper/sdk/web';

interface Listed {
  name: string;
  description: string;
  folder: string;
}

interface Answer {
  yours: Listed[];
  repositories: { id: string; name: string; skills: Listed[] }[];
  problems: string[];
}

function List({ skills, empty }: { skills: Listed[]; empty: string }) {
  if (!skills.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y divide-border rounded-lg border border-border bg-card">
      {skills.map(s => (
        <li key={s.name} className="px-3 py-2">
          <p className="flex items-baseline gap-2 text-sm">
            <span className="font-medium">{s.name}</span>
            <span className="text-xs text-muted-foreground">{s.folder}</span>
          </p>
          <p className="text-xs text-muted-foreground">{s.description}</p>
        </li>
      ))}
    </ul>
  );
}

export function SkillFolders() {
  const answer = useApi<Answer>('/skill-folders', { interval: false });
  if (!answer.data) return <Problem error={answer.error} />;
  const { yours, repositories, problems } = answer.data;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Every agent is told the name and description of each skill below, and reads one only when it fits the task. Type <code>!name</code> at the start of a
        message to point it at one. A repository’s skill wins over yours of the same name.
      </p>
      <section className="space-y-1.5">
        <h2 className="text-sm font-medium">Yours, on this machine</h2>
        <List skills={yours} empty="None in ~/.agents/skills or ~/.claude/skills." />
      </section>
      {repositories.map(r => (
        <section key={r.id} className="space-y-1.5">
          <h2 className="text-sm font-medium">{r.name}</h2>
          <List skills={r.skills} empty="None in .agents/skills or .claude/skills." />
        </section>
      ))}
      {problems.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">{problems.length} skipped</summary>
          <ul className="mt-1 list-disc pl-4">
            {problems.map(p => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
